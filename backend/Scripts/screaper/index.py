import os
import requests
from bs4 import BeautifulSoup
import pandas as pd
import random
import time
from stem import Signal
from stem.control import Controller
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service as FirefoxService
from selenium.webdriver.firefox.service import Service
from fake_useragent import UserAgent
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)

# Function to get a new Tor IP
def renew_tor_ip():
    with Controller.from_port(port=9051) as controller:
        controller.authenticate(password=os.environ.get('TOR_CONTROL_PASSWORD', ''))
        controller.signal(Signal.NEWNYM)
    logging.info("New Tor IP generated.")

# Proxy settings for Tor
tor_proxy = 'socks5h://localhost:9050'  # Tor's default SOCKS5 proxy address

# Setup SOCKS proxy for requests
def get_session():
    session = requests.Session()
    session.proxies = {
        'http': tor_proxy,
        'https': tor_proxy
    }
    # Randomize headers to trick detection
    ua = UserAgent()
    headers = {
        'User-Agent': ua.random,
        'Accept-Language': random.choice(['en-US,en;q=0.9', 'en-GB,en;q=0.8']),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1'
    }
    session.headers.update(headers)
    return session

# Get a new Selenium WebDriver with Tor as the proxy
def get_selenium_driver(proxy_host, proxy_port):
    fp = webdriver.FirefoxProfile()
    fp.set_preference("network.proxy.type", 1)  # Manual proxy
    fp.set_preference("network.proxy.socks", proxy_host)
    fp.set_preference("network.proxy.socks_port", int(proxy_port))
    fp.update_preferences()
    options = Options()
    options.headless = True
    return webdriver.Firefox(options=options, firefox_profile=fp)

# Function to get the HTML content of a page with retries
def get_page_content(url, session, retries=2):
    for attempt in range(retries):
        try:
            response = session.get(url, timeout=15)
            response.raise_for_status()  # Raise an exception for HTTP errors
            if "captcha" in response.text.lower():
                logging.warning("CAPTCHA encountered. Renewing IP and retrying...")
                renew_tor_ip()
                session = get_session()  # Get a new session with new IP
                continue  # Retry
            return response.text
        except requests.exceptions.RequestException as e:
            logging.warning(f"Request failed (attempt {attempt + 1}/{retries}): {e}")
            time.sleep(random.uniform(5, 10))  # Randomized delay before retrying
            renew_tor_ip()  # Renew IP on failure
            session = get_session()  # Update session with new headers
    return None

# Function to parse the content and extract data with retries and IP renewal
def parse_page(content, retries=2):
    soup = BeautifulSoup(content, 'html.parser')
    articles = soup.find_all('article', class_='entity-body')

    for article in articles:
        for attempt in range(retries):
            try:
                title_element = article.find('h3', class_='entity-title')
                if not title_element:
                    raise ValueError("Title element not found")

                title = title_element.get_text(strip=True)

                price_element = article.find('strong', class_='price')
                if not price_element:
                    raise ValueError("Price element not found")

                price_text = price_element.get_text(strip=True).replace('€', '').replace('.', '').replace(',', '')
                price = int(price_text)

                description_main = article.find('div', class_='entity-description-main')
                if not description_main:
                    raise ValueError("Description element not found")

                size_text = description_main.get_text(strip=True).split('m2')[0].split()[-1]
                size = float(size_text.replace(',', '.'))

                location_span = description_main.find('span', class_='entity-description-itemCaption')
                if location_span and "Lokacija:" in location_span.get_text(strip=True):
                    location = location_span.next_sibling.strip()
                else:
                    location = "Unknown Location"

                price_per_sqm = price / size if price > 10000 else price

                data.append({
                    'Title': title,
                    'Location': location,
                    'Price': price,
                    'Size (sqm)': size,
                    'Price per sqm': price_per_sqm
                })
                break  # Exit retry loop on success
            except (AttributeError, IndexError, ValueError) as e:
                logging.warning(f"Error parsing article (attempt {attempt + 1}/{retries}): {e}")
                if attempt < retries - 1:
                    time.sleep(random.uniform(3, 6))  # Randomized delay before retrying
                    renew_tor_ip()  # Renew IP on failure
                    session = get_session()  # Update session with new headers
                else:
                    logging.error("Failed to parse the article after multiple attempts.")
                    continue  # Move on to the next article

# Define the base URL
base_url = "https://www.njuskalo.hr/prodaja-stanova/zagreb?page="

# Prepare an empty list to store the data
data = []

# Loop through multiple pages
for page_num in range(1, 11):  # Adjust the range based on the number of pages you want to scrape
    logging.info(f"Scraping page {page_num}...")
    url = base_url + str(page_num)

    session = get_session()
    content = get_page_content(url, session)
    
    if content:
        parse_page(content)
    else:
        logging.warning(f"Skipping page {page_num} due to request failure.")

    delay = random.uniform(20, 35)  # Randomized longer delay to avoid detection
    logging.info(f"Sleeping for {delay:.2f} seconds.")
    time.sleep(delay)

    if page_num % 3 == 0:
        logging.info("Renewing Tor IP...")
        renew_tor_ip()

# Convert the data to a DataFrame and perform further analysis
df = pd.DataFrame(data)

if not df.empty and 'Location' in df.columns:
    retry_attempts = 2
    for attempt in range(retry_attempts):
        if df['Location'].eq('Unknown Location').any():
            logging.warning(f"Attempt {attempt + 1}: Found 'Unknown Location'. Retrying...")
            renew_tor_ip()
            content = get_page_content(url, session)
            if content:
                parse_page(content)
            else:
                logging.warning(f"Skipping page {page_num} due to request failure.")
            time.sleep(random.uniform(10, 20))  # Randomized delay
        else:
            break

    avg_prices = df.groupby('Location')['Price per sqm'].mean().sort_values(ascending=False)
    logging.info("\nAverage price per square meter by location:")
    logging.info(avg_prices)

    df.to_csv('apartment_prices_zagreb.csv', index=False)

    logging.info("\nAverage price per square meter for each area in Zagreb:")
    area_avg_prices = df.groupby('Location')['Price per sqm'].mean().reset_index()
    logging.info(area_avg_prices)

    logging.info("\nNumber of apartments by location:")
    location_counts = df['Location'].value_counts().reset_index()
    location_counts.columns = ['Location', 'Number of Apartments']
    logging.info(location_counts)

    location_summary = pd.merge(area_avg_prices, location_counts, on='Location')
    logging.info("\nLocation summary (Average Price per sqm and Number of Apartments):")
    logging.info(location_summary)

    location_summary.to_csv('location_summary_zagreb.csv', index=False)

else:
    logging.error("No data was extracted or the 'Location' column is missing.")
